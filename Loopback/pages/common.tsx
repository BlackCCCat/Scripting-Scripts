export function copyWithFeedback(value: string): void {
  Pasteboard.setString(value);
  HapticFeedback.notificationSuccess();
}
