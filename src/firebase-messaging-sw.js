/* eslint-disable no-undef */
/**
 * Service worker that receives push notifications while the app is closed.
 *
 * Firebase requires this file to sit at the site root with this exact name, and
 * it cannot import from the Angular bundle, so the Firebase config is repeated
 * here. These values are public by design: they identify the project, they do
 * not authorize anything.
 *
 * Keep the config in sync with `set-env.js`.
 */
importScripts("https://www.gstatic.com/firebasejs/11.6.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/11.6.1/firebase-messaging-compat.js");

firebase.initializeApp({
	projectId: "project-gym-e5005",
	appId: "1:437288461955:web:cf931e31562c7601059db6",
	storageBucket: "project-gym-e5005",
	apiKey: "AIzaSyCa5LaZB6Gscv5V7Du-bH01oBkx0dUBLUo",
	authDomain: "project-gym-e5005.firebaseapp.com",
	messagingSenderId: "437288461955",
});

const messaging = firebase.messaging();

/**
 * Background messages arrive here. The payload is sent as `notification` +
 * `data`, so the browser may already display it; showing it again would
 * duplicate the notification on some platforms. Only render it ourselves when
 * the payload carries data alone.
 */
messaging.onBackgroundMessage((payload) => {
	if (payload.notification) {
		return;
	}

	const { title, body, url } = payload.data ?? {};
	if (!title) {
		return;
	}

	self.registration.showNotification(title, {
		body,
		icon: "/assets/icon/favicon.png",
		data: { url: url || "/" },
	});
});

/** Opens the app on the screen the notification points at. */
self.addEventListener("notificationclick", (event) => {
	event.notification.close();

	const target = event.notification?.data?.url || "/";

	event.waitUntil(
		self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
			// Reuse an open tab when there is one; opening a second copy of the
			// app loses whatever the person was doing.
			for (const client of windows) {
				if ("focus" in client) {
					client.navigate(target);
					return client.focus();
				}
			}

			return self.clients.openWindow(target);
		}),
	);
});
