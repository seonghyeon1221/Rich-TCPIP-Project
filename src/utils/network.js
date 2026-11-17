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
function resolveNetwork(remoteAddress, ifaces = os.networkInterfaces()) {
  const ip = normalizeIp(remoteAddress);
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

module.exports = { resolveNetwork, normalizeIp, ipv4ToInt };
