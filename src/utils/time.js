'use strict';
const config = require('../config');

// DB(dateStrings) 의 'YYYY-MM-DD HH:MM:SS'(DB_TIMEZONE 기준) → ISO 8601 (+09:00 처럼 오프셋 포함)
// 앱이 시간대를 헷갈리지 않도록 항상 오프셋을 붙여서 내려보낸다
function iso(s) {
  if (!s) return null;
  return `${String(s).replace(' ', 'T')}${config.db.timezone}`;
}

module.exports = { iso };
