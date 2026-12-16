# Voxelume on the office Mac

Open [Voxelume](https://office-mac-cli.tail3158df.ts.net:10443/) with Tailscale connected and access to TCP 10443. Keep the Mac awake, online and signed in. Tailscale Serve runs in the background; nginx runs under Alpha Bro, not Homebrew Services. Its [configuration](voxelume.nginx.conf) and release live under `~/.local/share/voxelume` outside the task worktree.

## Health and restart

In Alpha Bro → Production → Voxelume, check status and logs. Use Restart (Start if stopped) and approve the action. After a Mac restart, check Tailscale and Alpha Bro are running, then check:

```sh
curl -fsSI http://127.0.0.1:4181/
tailscale serve status | grep -A1 ':10443 '
curl -fsSI https://office-mac-cli.tail3158df.ts.net:10443/
```

Expect HTTP 200 and a tailnet-only proxy to `127.0.0.1:4181`. If the route is missing and 10443 is free, restore with `sudo tailscale serve --bg --https=10443 http://127.0.0.1:4181`. Never reset all routes. If only remote access fails, check client Tailscale DNS and tailnet permissions for this port.

## Updates and rollback

Restarting validates nginx configuration, not application source. From a clean checkout of the desired commit, publish a new static release on the Mac:

```sh
(
  set -e
  root="$HOME/.local/share/voxelume"
  rev=$(git rev-parse --short HEAD)
  test ! -e "$root/releases/$rev"
  npm ci --include=dev
  npm test
  npm run build
  cp -R dist "$root/releases/$rev"
  cd "$root"
  readlink current  # record the previous target for rollback
  ln -s "releases/$rev" current.next
  mv -fh current.next current
)
```

Repeat health checks and reload the sample. To roll back, from `~/.local/share/voxelume` run `ln -s releases/6bc5dae current.next && mv -fh current.next current` (replace the initial release with the recorded target as appropriate). Keep known-good releases. To withdraw access, verify the proxy is still Voxelume, run `sudo tailscale serve --https=10443 off`, then stop Voxelume in Alpha Bro.

## Initial verification (release 6bc5dae)

- `npm test`: 18 passed, 0 failed. `npm run build`: TypeScript no-emit check, Vite and offline build passed. JS 642.28 kB (168.13 kB gzip), above Vite's 500 kB warning threshold.
- Alpha Bro reported running, no last error. nginx listened only on 127.0.0.1:4181; homepage matched dist/index.html byte for byte.
- Serve reported tailnet only; removing the new port and handler from the comparison left identical settings. HTTPS GET returned 200, curl TLS verification result 0.
- Isolated Chrome on the host fetched JS, CSS, font, icon and Sakura Cottage.schem over HTTPS (200); Save enabled and count was 12,425 blocks. No reboot or second-device test performed. On another authorized device, open the link and check for the same count.
