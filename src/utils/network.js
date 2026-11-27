'use strict';
const os = require('os');
const crypto = require('crypto');

/**
 * "같은 로컬 네트워크" 판별 — 클라이언트가 보내는 Wi-Fi 정보(BSSID 등)를 쓰지 않는다.
 * (iOS 는 BSSID 접근에 특수 권한이 필요하고, 클라이언트 값은 위조도 가능하기 때문)
 *
 * 대신 서버가 요청의 "출발지 IP" 를 보고, 자신의 네트워크 인터페이스 중
 * 그 IP 가 속한 서브넷을 찾는다. → 앱이 같은 서브넷에 있어야만 그룹이 정해진다.
 *   그룹 키 = SHA-256( 서버 NIC MAC | 서브넷 CIDR )
 * 서버가 직접 연결된 네트워크(같은 공유기)에서 온 요청만 판별되므로 iOS/Android 동일하게 동작한다.
 */

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function normalizeIp(addr) {
  if (!addr || typeof addr !== 'string') return null;
  if (addr === '::1') return '127.0.0.1';
  if (addr.startsWith('::ffff:')) return addr.slice(7); // IPv4-mapped IPv6
  return addr;
}

function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return null;
    n = n * 256 + Number(p);
  }
  return n >>> 0;
}

const intToIpv4 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
const maskOf = (prefix) => (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);

/**
 * @param {string} remoteAddress  req.socket.remoteAddress
 * @param {object} [ifaces]       테스트용으로 주입 가능 (기본: os.networkInterfaces())
 * @returns {{iface:string, bssid:string, subnet:string, hash:string} | null}
 */
// 서버 PC 자신이 연결된 실제 LAN(Wi-Fi) 주소 하나. 내부(loopback)·링크로컬(169.254) 제외, 이름순이 아닌 OS 나열 순서(보통 en0/wlan0 이 먼저).
// 가상/터널 어댑터 (Windows Hyper-V·WSL, VirtualBox, VMware, Docker, VPN 등) — 같은 Wi-Fi 의 폰이 닿을 수 없는 주소라 고르지 않는다
const VIRTUAL_IFACE_RE = /^(vEthernet|VirtualBox|VMware|vmnet|vboxnet|docker|br-|veth|virbr|utun|tun|tap|bridge|awdl|llw|ZeroTier|Tailscale|tailscale|wg|Hyper-V|WSL)/i; // 루프백은 internal 로 거른다 ("Local Area Connection" 같은 실제 랜 이름을 잘못 거르지 않게)

/** 폰이 닿을 수 있는 이 PC 의 LAN IPv4 목록 (가상 어댑터·링크로컬 제외). OS 나열 순서 */
function lanCandidates(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (VIRTUAL_IFACE_RE.test(name)) continue;
    for (const i of list || []) {
      if ((i.family !== 'IPv4' && i.family !== 4) || i.internal || !i.cidr || !i.address) continue;
      if (i.address.startsWith('127.') || i.address.startsWith('169.254.')) continue;
      out.push({ name, address: i.address, cidr: i.cidr });
    }
  }
  return out;
}

// 서버가 시작할 때 "기본 경로(인터넷으로 나가는 길)" 로 확인한 실제 Wi-Fi 주소 (detectPrimaryLanIp)
let preferredIp = null;
function setPreferredLanIp(ip) { preferredIp = ip || null; }

/**
 * 이 PC 의 실제 Wi-Fi(LAN) 주소 하나를 찾는다. UDP 소켓을 바깥 주소로 "연결"만 해 보면(패킷은 보내지 않음)
 * OS 가 기본 경로의 출발 주소를 알려 준다 → 가상 어댑터가 여러 개 있어도 진짜 Wi-Fi 주소를 고를 수 있다.
 * 인터넷이 없으면 가상 어댑터를 뺀 첫 번째 주소. 반환: 주소 문자열 또는 null
 */
function detectPrimaryLanIp() {
  const dgram = require('dgram');
  const fallback = () => (lanCandidates()[0] || {}).address || null;
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    const done = (ip) => { try { s.close(); } catch (_) { /* 이미 닫힘 */ } resolve(ip); };
    s.on('error', () => done(fallback()));
    try {
      s.connect(53, '8.8.8.8', () => {
        let ip = null;
        try { ip = s.address().address; } catch (_) { ip = null; }
        const ok = ip && lanCandidates().some((c) => c.address === ip);
        done(ok ? ip : fallback());
      });
    } catch (_) {
      done(fallback());
    }
    setTimeout(() => done(fallback()), 1500).unref();
  });
}

function primaryLanIp(ifaces) {
  const cands = lanCandidates(ifaces);
  if (preferredIp && cands.some((c) => c.address === preferredIp)) return preferredIp;
  return (cands[0] || {}).address || null;
}

function resolveNetwork(remoteAddress, ifaces = os.networkInterfaces()) {
  let ip = normalizeIp(remoteAddress);
  // 서버 PC 에서 온 요청(127.0.0.1: iOS 시뮬레이터·크롬·안드로이드 에뮬레이터 10.0.2.2)은 서버 PC 가 연결된 Wi-Fi 와 같은 네트워크로 본다.
  // 그러지 않으면 같은 Wi-Fi 의 실제 폰과 다른 그룹이 되어, 서로의 요청이 안 보이고 알림을 눌러도 "요청을 찾을 수 없음"이 된다.
  // (예전처럼 loopback 을 따로 두려면 NETWORK_LOOPBACK_AS_LAN=0)
  if (ip && ip.startsWith('127.') && process.env.NETWORK_LOOPBACK_AS_LAN !== '0') {
    ip = primaryLanIp(ifaces) || ip;
  }
  const ipInt = ip ? ipv4ToInt(ip) : null;
  if (ipInt === null) return null;

  let best = null;
  for (const [name, list] of Object.entries(ifaces)) {
    for (const i of list || []) {
      if ((i.family !== 'IPv4' && i.family !== 4) || !i.cidr) continue;
      const [base, prefixStr] = i.cidr.split('/');
      const prefix = Number(prefixStr);
      const baseInt = ipv4ToInt(base);
      if (baseInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) continue;
      const mask = maskOf(prefix);
      if (((ipInt & mask) >>> 0) === ((baseInt & mask) >>> 0)) {
        // 여러 인터페이스에 겹치면 더 구체적인(prefix 가 긴) 네트워크를 선택
        if (!best || prefix > best.prefix) {
          best = { iface: name, prefix, mac: i.mac, network: (baseInt & mask) >>> 0 };
        }
      }
    }
  }
  if (!best) return null;

  const bssid = (best.mac || '00:00:00:00:00:00').toUpperCase();
  const subnet = `${intToIpv4(best.network)}/${best.prefix}`;
  return { iface: best.iface, bssid, subnet, hash: sha256(`${bssid}|${subnet}`) };
}

module.exports = { resolveNetwork, normalizeIp, ipv4ToInt, lanCandidates, detectPrimaryLanIp, setPreferredLanIp };
