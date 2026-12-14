// The web build has no notifications: the profile shows no button for them.
export const hasNotifications = false
export const turnOnNotifications = async () => false
export const postTestNotification = async (_payload: string) => {}
export const NotificationTaps = () => null
