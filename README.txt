AOG - All Our Games

Open-source Windows desktop game library built with Tauri, React, TypeScript,
Rust, and SQLite.

DEVELOPMENT

Requirements: Node.js, Rust MSVC toolchain, .NET 8 SDK, and Microsoft WebView2
Runtime.

    npm install
    npm run tauri dev

Create a Windows app bundle:

    npm run tauri build

PUBLISHING AN UPDATE

The Windows updater reads public releases from
AOG-Studios/AOG-All-Our-Games. To publish one:

1. Keep versions in package.json, package-lock.json, src-tauri/Cargo.toml, and
   src-tauri/tauri.conf.json identical.
2. Add a matching "## x.y.z" section to CHANGELOG.txt.
3. Push a tag named vx.y.z.

The release workflow builds the NSIS installer and AOG executable, then attaches
both with version-specific release notes, CHANGELOG.txt, and SHA-256 checksums.
The app checks for releases at startup and from the AOG menu.
Installing a published update verifies GitHub's SHA-256 asset digest, runs the
setup, and reopens AOG.

For local Epic sign-in, set AOG_EPIC_CLIENT_ID and AOG_EPIC_CLIENT_SECRET in
the ignored .env.local file. Never commit credentials.

The local library database is library.sqlite in the AOG application data
folder. Steam and Epic refresh tokens are stored in Windows Credential Manager.

LICENSE

AOG's original code is licensed under the MIT License in LICENSE. Bundled
third-party components retain their own licenses and notices; see
THIRD_PARTY_NOTICES.txt and src-tauri/steam-bridge/THIRD-PARTY-NOTICES.txt.
