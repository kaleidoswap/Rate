// react-native-web's Text behind a writable `default`, so theme/satoshiText.ts
// can swap in its font wrapper exactly as it does on a phone.
const real = require('react-native-web/dist/exports/Text');
module.exports = { __esModule: true, default: real.default };
