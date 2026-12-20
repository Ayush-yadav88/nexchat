# NexChat — Linux desktop messenger

Fresh Tauri 2 / React / TypeScript / Supabase project. No existing project required. This is a functional MVP source package, not a compiled installer.

## 1. Arch / EndeavourOS prerequisites

Use Node 22 or newer compatible LTS (Node 24 recommended), pnpm and Rust. Your old Node 20.19.6 is below the current Supabase SDK requirement. If using nvm: nvm install 24 && nvm use 24. If missing system dependencies:
```bash
sudo pacman -Syu
sudo pacman -S --needed base-devel curl wget file openssl webkit2gtk-4.1 appmenu-gtk-module libappindicator-gtk3 librsvg xdotool rustup
rustup default stable
node --version
pnpm --version
rustc --version
```
If pnpm is missing: install Node/npm and use `npm install -g pnpm` or your Node version manager. Do not run pnpm as root. See https://v2.tauri.app/start/prerequisites/ for distro changes. No Android setup needed.

## 2. Supabase (reuse the existing project)

Open the existing project (wcmvltcteuhadocqhglw). SQL Editor → New query → paste all of `supabase/setup.sql` → Run. It creates four isolated nexchat_ tables, membership-scoped RLS and RPC, private file bucket, and realtime publication for messages. Existing unrelated tables and users are not deleted. Authenticated users can browse public-to-members username, display name and bio; emails are not exposed by the profile table. This does not implement end-to-end encryption.

Authentication → Providers: enable Email, permit signups, disable Phone if no other app depends on it. Confirm email can be disabled temporarily in development; enable in production. Existing phone-only users must create/link email accounts; their identities are not migrated by this script.

Authentication → URL Configuration → add exact redirect URLs:
- nexchat://auth/confirm
- nexchat://auth/recovery
- http://127.0.0.1:1420/auth/confirm
- http://127.0.0.1:1420/auth/recovery

Use the default confirmation and recovery email templates (ConfirmationURL); do not change them to OTP templates. Set Site URL to your development browser address for local testing, and to your real public landing page before production. Custom SMTP may be needed to send messages to real users on your hosted plan. Supabase's default sender is restricted/rate-limited. The PKCE flow requires opening the email on the same machine and in the same NexChat installation that requested it. Linux custom URL registration is attempted during debug startup and installed bundles register the scheme. If the browser blocks the custom scheme, allow opening NexChat, or paste the final callback URL containing the code into the login page's troubleshooting form. Never share the link/code; a fresh recovery request invalidates an older PKCE verifier. Do not paste the initial supabase.co verification link into that form. Browser-only pnpm dev testing uses the HTTP callbacks and same browser profile. Native deep linking needs OS registration and must be tested on the actual Linux machine. No OTP phone login is present.

## 3. Install and start

Extract the ZIP into a parent folder containing no existing nexchat directory.
```bash
cd ~/Projects
unzip ~/Downloads/nexchat-complete.zip
cd nexchat
bash setup.sh
pnpm tauri dev
```
The script asks for your EXISTING public publishable key (not service_role or secret). It creates .env.local using your existing project URL and preserves an existing .env.local. You can instead copy .env.example to .env.local and edit the key. The key is a public client credential, and RLS protects data. Never copy a privileged secret into a VITE_ variable. The Tauri CSP is pinned to your project host; if you change project URL, update src-tauri/tauri.conf.json too.

## 4. Test
- Register an email/password account. If confirmations enabled, follow the confirmation email. Pick a unique username and display name.
- Sign out in settings and log back in; close/reopen to test persistent session. Session storage uses the default WebView local storage, not an OS keychain.
- Create a second email account with a different username, preferably on a separate machine/user profile, and complete profile setup.
- Find the other username in People, click to start a private chat. Send messages in both directions. Create a group with New group and choose members; new conversations refresh every 10 seconds.
- Send a small file (up to 10 MB) and click attachment to download. WebView file downloads should be checked on your distro.
- Verify RLS with a third account that is not a conversation member. It must not see those messages/files.
- Test dark/light theme, profile edit, password recovery. Use private test accounts; never use a production user's password.
- For production package: `pnpm tauri build`. Output under src-tauri/target/release/bundle/. AppImage bundling may require Linux-specific additional tooling; .deb is for Debian-family distros, not native Arch installation.

## Features and limits
Included: fresh desktop shell, login/signup, recovery, profile setup/edit, saved session, logout, dark/light theme, user discovery, direct and group chats, real-time incoming messages with polling fallback, private file upload/download. Loads latest 200 messages per chat. No hardcoded demo contacts.
Not included: voice/video calling, voice notes, presence, typing, read receipts, status stories, push notifications, message deletion/editing, group administration, end-to-end encryption, profile avatar upload, account deletion or production security audit. These are future milestones, not placeholder buttons.
