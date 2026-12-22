// React Native provides a native global WebSocket; Node's `ws` package pulls
// Node built-ins (`stream`, `http`, `net`, `tls`) that Metro cannot bundle.
const NativeWebSocket = globalThis.WebSocket;
module.exports = NativeWebSocket;
module.exports.default = NativeWebSocket;
module.exports.WebSocket = NativeWebSocket;
