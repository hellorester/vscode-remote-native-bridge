# Remote Native Bridge（VS Code 远程文件本地联动扩展）

[English](README.md) · [下载 VSIX](https://github.com/hellorester/vscode-remote-native-bridge/releases/latest)

在 **VS Code Remote SSH** 窗口中，通过本地网络挂载（SMB / NFS / SSHFS）直接用**本机桌面应用**（WPS Office、Microsoft Office、预览等）编辑远程原文件，或一键在 **Finder / 文件资源管理器** 中定位，省去下载 → 修改 → 重新上传的步骤。

适合与 [Office Preview • Read Only](https://marketplace.visualstudio.com/items?itemName=hellorester.vscode-office-preview) 搭配使用，组成完整的远程/AI 文档工作流：

```text
VS Code Remote SSH
  ├── 在 VS Code 内只读预览（Office Preview）
  ├── 使用本地应用编辑（直接改写 SMB/NFS 挂载的远程原文件）
  └── 在本地文件管理器中显示（Finder / 资源管理器）
```

## 主要特性

- **零临时副本**：直接将 Remote SSH 路径映射到本地挂载目录，保存即同步到远端。
- **macOS SMB 按需自动重连**：支持为映射配置可选的 `smbUrl`；电脑休眠断开挂载后，右键打开/定位会自动唤起 Finder 重新挂载并等待就绪（自动兼容 `/Volumes/共享名-1` 等编号挂载点）。
- **灵活的应用分发**：支持系统默认应用、按映射指定默认应用、按文件后缀指定应用（`appByExtension`），以及右键 **Open in Local App With…** 临时选择。
- **兼容 Windows 与 Linux 远端路径**：同时支持 Windows 盘符路径（`D:/Work`、`D:\Work`）和 POSIX 路径（`/home/user/docs`）。
- **安全约束**：纯本地 UI 侧运行（`extensionKind: ["ui"]`），校验 `smb://`/`cifs://` 协议，全程使用 `execFile` 无 Shell 注入，拦截 `..` 路径穿越并用 `fs.realpath` 防止符号链接逃逸挂载根目录。

## 配置示例

在 VS Code 设置中搜索 `remoteNativeBridge.mappings`（或执行 **Remote Native Bridge: Configure Path Mappings**）：

下面的地址和路径仅作示例，请替换为自己的 SSH 别名、共享地址和挂载路径。

```json
{
  "remoteNativeBridge.mappings": [
    {
      "name": "共享文档",
      "remoteHost": "example-server",
      "remotePath": "D:/共享文档",
      "localPath": "/Volumes/共享文档",
      "smbUrl": "smb://WORKGROUP;user@192.0.2.10/%E5%85%B1%E4%BA%AB%E6%96%87%E6%A1%A3",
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

## 开源协议

[MIT](LICENSE)
