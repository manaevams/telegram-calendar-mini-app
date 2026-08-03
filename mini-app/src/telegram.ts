export interface TelegramWebApp {
  BackButton: {
    hide(): void;
    offClick(callback: () => void): void;
    onClick(callback: () => void): void;
    show(): void;
  };
  colorScheme: "dark" | "light";
  expand(): void;
  initData: string;
  ready(): void;
  setHeaderColor(color: string): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export const telegram = window.Telegram?.WebApp;

export function prepareTelegram(): void {
  telegram?.expand();
  telegram?.setHeaderColor("#17372e");
  telegram?.ready();
}

export function setTelegramBack(handler?: () => void): void {
  if (telegram === undefined) return;
  telegram.BackButton.hide();
  if (handler !== undefined) {
    telegram.BackButton.onClick(handler);
    telegram.BackButton.show();
  }
}
