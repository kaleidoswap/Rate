import { Alert as SystemAlert, type AlertButton, type AlertOptions } from 'react-native';

export type AppAlertButton = AlertButton;
export interface AppAlertRequest { title: string; message?: string; buttons?: AlertButton[]; options?: AlertOptions }

let show: ((request: AppAlertRequest) => void) | null = null;

/** Mounted once at the app's root. Returns the undo. */
export function setAppAlertHost(host: (request: AppAlertRequest) => void): () => void {
  show = host;
  return () => { if (show === host) show = null; };
}

/** React Native's `Alert.alert`, drawn in the app's own style; the system's while no host is mounted. */
export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions): void {
    if (show) show({ title, message, buttons, options });
    else if (options) SystemAlert.alert(title, message, buttons, options);
    else if (buttons) SystemAlert.alert(title, message, buttons);
    else if (message !== undefined) SystemAlert.alert(title, message);
    else SystemAlert.alert(title);
  },
};
