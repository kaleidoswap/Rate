// Stand-in for a native-only module in the browser preview. Any export is a
// function that rejects, so a screen that reaches for the module shows its own
// error state instead of the bundle failing to load.
const reject = (name) => {
  const fn = () => Promise.reject(new Error(`${String(name)} is not available in the web preview`));
  return new Proxy(fn, { get: (target, key) => (key in target ? target[key] : reject(`${String(name)}.${String(key)}`)) });
};
module.exports = new Proxy({ __esModule: true }, {
  get: (target, key) => (key in target ? target[key] : key === 'default' ? module.exports : reject(key)),
});
