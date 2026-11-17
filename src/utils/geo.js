'use strict';

// MySQL ST_Distance_Sphere 와 같은 지구 반지름(m)을 써서 SQL 거리와 값이 일치하도록 한다
const EARTH_RADIUS_M = 6370986;
const rad = (d) => (d * Math.PI) / 180;

// 두 좌표 사이의 직선(대원) 거리, 미터 단위
function haversineM(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

module.exports = { haversineM };
