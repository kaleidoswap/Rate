// @qvac/sdk in the browser preview: the model catalog is real data (the screens
// list it), the runtime is not there. On-device AI needs a phone.
const models = require('../../../node_modules/@qvac/inference/dist/models/registry/models.js');
const unavailable = require('./unavailable');
module.exports = new Proxy({ __esModule: true, VERBOSITY: { ERROR: 0, WARN: 1, INFO: 2, DEBUG: 3 } }, {
  get: (target, key) => (key in target ? target[key] : key in models ? models[key] : unavailable[key]),
});
