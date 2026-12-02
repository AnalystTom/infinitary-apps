# Infinitary mobile web

A phone-sized page for the first mate on a computer with no screen, for phones with no Infinitary app, such as Android.
It shows cards waiting on you, the conversation with your first mate, tasks by lane and Activity, and lets you answer cards, reply, message your first mate, and start, stop or steer tasks.

A small Node server on the first mate's computer runs `infinitary-axi`, the person's own command, for each request, and serves the page.
It listens on loopback only.
`tailscale serve` publishes it over HTTPS to your tailnet, and the server lets in only the Tailscale logins you list.

## Set up on the first mate's computer

```sh
cd mobile-web
npm ci
npm run build
mkdir -p ~/.config/infinitary-mobile-web
cat > ~/.config/infinitary-mobile-web/env <<CONF
MOBILE_WEB_PORT=47710
MOBILE_WEB_AXI_BIN=$HOME/.local/bin/infinitary-axi
MOBILE_WEB_ALLOWED_LOGINS=you@example.com
CONF
chmod 600 ~/.config/infinitary-mobile-web/env
ln -sf "$PWD/deploy/infinitary-mobile-web.service" ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now infinitary-mobile-web
tailscale serve --bg --https=10020 http://127.0.0.1:47710
```

The unit expects this checkout at `~/DEV/infinitary-apps-mobile-web`; change `WorkingDirectory` if yours is elsewhere.

## On the phone

Join the phone to the same tailnet, open `https://<computer>.<tailnet>.ts.net:10020`, and choose **Add to Home screen**.

## Checks

```sh
npm run check
node scripts/screenshot-live.ts https://<computer>.<tailnet>.ts.net:10020 screenshots
```

`npm run check` typechecks, lints, builds and runs the Playwright journeys on a Pixel 7 and a desktop viewport against a stand-in `infinitary-axi` (`tests/fixtures/fake-axi.mjs`).
The screenshot script reads the live page, which only works from a device on the tailnet.
