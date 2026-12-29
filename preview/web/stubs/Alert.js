// react-native-web's Alert does nothing, so every "are you sure?" in the app
// would silently swallow its action. The preview maps it to browser dialogs:
// one button -> alert, cancel + one action -> confirm, more -> a numbered prompt.
function alert(title, message, buttons) {
  const text = [title, message].filter(Boolean).join('\n\n');
  const list = buttons && buttons.length ? buttons : [{ text: 'OK' }];
  const run = (button) => button && button.onPress && button.onPress();
  if (list.length === 1) { globalThis.alert(text); run(list[0]); return; }
  const cancel = list.find((b) => b.style === 'cancel');
  const actions = list.filter((b) => b !== cancel);
  if (cancel && actions.length === 1) {
    run(globalThis.confirm(`${text}\n\n[OK] ${actions[0].text}   [Cancel] ${cancel.text}`) ? actions[0] : cancel);
    return;
  }
  const menu = list.map((b, i) => `${i + 1}. ${b.text}`).join('\n');
  const choice = Number(globalThis.prompt(`${text}\n\n${menu}`, String(list.indexOf(actions[actions.length - 1]) + 1)));
  run(list[choice - 1] ?? cancel);
}
module.exports = { __esModule: true, default: { alert, prompt: alert } };
