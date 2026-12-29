# Remote Native Bridge for VS Code

[简体中文](README.zh-CN.md) · [Download the VSIX](https://github.com/hellorester/vscode-remote-native-bridge/releases/latest)

Open and reveal **Remote SSH** files directly in your **local desktop apps** (WPS Office, Microsoft Office, Preview, Keynote, etc.) and **Finder / File Explorer** via local network mounts (SMB, NFS, SSHFS) — without downloading, editing a copy, and re-uploading.

Designed to pair naturally with [Office Preview • Read Only](https://marketplace.visualstudio.com/items?itemName=hellorester.vscode-office-preview) for AI-agent and remote document workflows:

```text
VS Code Remote SSH
  ├── Read-only preview inside VS Code (Office Preview)
  ├── Open in Local App (edits save directly to the remote file over SMB/NFS)
  └── Reveal in Local File Manager (Finder / Explorer)
```

## Features

- **Zero temp copies**: Maps Remote SSH paths directly to your local mounted share so edits save straight back to the remote host.
- **On-demand macOS SMB reconnect**: Optionally configure `smbUrl` per mapping — if Finder disconnected your SMB share after sleep, clicking Open/Reveal automatically triggers Finder to reconnect and waits until mounted (supporting numbered mount points like `/Volumes/Share-1`).
- **Flexible app routing**: Use the OS default app, set a per-mapping default `app`, override by file extension (`appByExtension`), or pick from a QuickPick menu via **Open in Local App With…**.
- **Works with Windows & Linux SSH remotes**: Handles both Windows drive paths (`D:/Work`, `D:\Work`) and POSIX paths (`/home/user/docs`).
- **Safe by design**: Runs locally (`extensionKind: ["ui"]`), validates `smb://` / `cifs://` schemes, uses `execFile` with no shell interpolation, blocks path traversal (`..`), and verifies `fs.realpath` containment so symlinks cannot escape the mapped mount.

## Configuration

Open VS Code Settings and search for `remoteNativeBridge.mappings` (or run **Remote Native Bridge: Configure Path Mappings**):

Replace the example SSH alias, documentation IP address and paths with your own settings.

```json
{
  "remoteNativeBridge.mappings": [
    {
      "name": "SharedDocs",
      "remoteHost": "example-server",
      "remotePath": "D:/SharedDocs",
      "localPath": "/Volumes/SharedDocs",
      "smbUrl": "smb://user@192.0.2.10/SharedDocs",
      "app": "/Applications/wpsoffice.app"
    }
  ],
  "remoteNativeBridge.appByExtension": {
    ".docx": "/Applications/wpsoffice.app",
    ".xlsx": "/Applications/Microsoft Excel.app"
  },
  "remoteNativeBridge.apps": [
    { "label": "WPS Office", "path": "/Applications/wpsoffice.app" },
    { "label": "Microsoft Word", "path": "/Applications/Microsoft Word.app" }
  ]
}
```

### Mapping Fields

| Field | Required | Description |
| --- | --- | --- |
| `remoteHost` | Yes | SSH host alias in VS Code Remote SSH (e.g. `windows`), or `*` for any SSH host. |
| `remotePath` | Yes | Remote root directory (`D:/Work` or `/home/alice/work`). |
| `localPath` | Yes | Local mounted directory (`/Volumes/Work`, `Z:\Work`, or `/mnt/work`). |
| `name` | No | Friendly label shown in reconnect notifications. |
| `smbUrl` | No | macOS SMB URL (`smb://...`) for automatic on-demand reconnect when unmounted. |
| `app` | No | Default local application path or name. Omit to use the OS default app. |
| `extensions` | No | Optional allowlist of file extensions (e.g. `[".docx", ".xlsx"]`). Empty allows all files. |

## Commands

Available from the Explorer context menu, Editor tab context menu, and Command Palette in Remote SSH windows:

- **Open in Local App** (`remoteNativeBridge.open`)
- **Open in Local App With…** (`remoteNativeBridge.openWith`)
- **Reveal in Local File Manager** (`remoteNativeBridge.reveal`)
- **Configure Path Mappings** (`remoteNativeBridge.configure`)

## Scope and Limits

- Requires a trusted workspace (Restricted Mode is unsupported).
- Only supports `vscode-remote` URIs with `ssh-remote` authority.
- On-demand SMB reconnect uses macOS `/sbin/mount` and `/usr/bin/open`; on Windows and Linux, mount your share beforehand and point `localPath` to it.

## License

[MIT](LICENSE)
