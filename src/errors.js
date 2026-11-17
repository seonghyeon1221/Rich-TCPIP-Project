'use strict';

// 표준 에러: { error: { code, message } } 형태로 응답된다 (app.js 의 에러 핸들러)
class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra; // 응답 error 객체에 합쳐질 추가 필드 (선택)
  }
}

// Express 4 는 async 핸들러의 reject 를 자동으로 잡지 못하므로 감싸서 next(err) 로 넘긴다
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = { HttpError, asyncHandler };
