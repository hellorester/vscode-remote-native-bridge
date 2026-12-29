'use strict';

const fs = require('node:fs/promises');
const vscode = require('vscode');
const { matchMapping, isExtensionAllowed, resolveAppForFile } = require('./mapping');
const { ensureMountRoot, resolveSafeTarget, launchNative } = require('./native');

function getConfig() {
  const cfg = vscode.workspace.getConfiguration('remoteNativeBridge');
  return {
    mappings: cfg.get('mappings', []),
    apps: cfg.get('apps', []),
    appByExtension: cfg.get('appByExtension', {}),
    reconnectTimeoutSeconds: cfg.get('reconnectTimeoutSeconds', 90),
  };
}

function resolveTargetUri(uri) {
  if (uri && uri.scheme) return uri;
  const active = vscode.window.activeTextEditor?.document?.uri;
  if (active && active.scheme) return active;
  const activeTab = vscode.window.tabGroups?.activeTabGroup?.activeTab?.input;
  if (activeTab && activeTab.uri && activeTab.uri.scheme) return activeTab.uri;
  return null;
}

async function promptMissingMapping(uri) {
  const action = await vscode.window.showWarningMessage(
    `Remote Native Bridge: No path mapping matches "${uri.path}" on ${uri.authority}.`,
    'Configure Mappings'
  );
  if (action === 'Configure Mappings') {
    await vscode.commands.executeCommand(
      'workbench.action.openSettings',
      'remoteNativeBridge.mappings'
    );
  }
}

async function pickApp(config, currentDefault) {
  const items = [
    {
      label: '$(link-external) System Default Application',
      description: currentDefault ? '' : 'default',
      appPath: '',
    },
  ];
  const seen = new Set(['']);
  if (currentDefault && !seen.has(currentDefault)) {
    seen.add(currentDefault);
    items.push({
      label: `$(window) ${currentDefault}`,
      description: 'configured default',
      appPath: currentDefault,
    });
  }
  for (const app of config.apps || []) {
    if (!app || !app.path || seen.has(app.path)) continue;
    seen.add(app.path);
    items.push({
      label: `$(window) ${app.label || app.path}`,
      description: app.path,
      appPath: app.path,
    });
  }
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: 'Choose a local application to open the remote file',
  });
  return picked ? picked.appPath : undefined;
}

async function handleAction(uriArg, { reveal = false, chooseApp = false } = {}) {
  const uri = resolveTargetUri(uriArg);
  if (!uri) {
    vscode.window.showInformationMessage('Select a file or folder in a Remote SSH workspace first.');
    return;
  }

  const config = getConfig();
  const matched = matchMapping(uri, config.mappings);
  if (!matched) {
    await promptMissingMapping(uri);
    return;
  }

  const { mapping, relativePath } = matched;
  if (!reveal && !isExtensionAllowed(relativePath, mapping)) {
    throw new Error(
      `File type is not in the allowed extensions list for mapping "${mapping.name || mapping.remotePath}".`
    );
  }

  let explicitApp;
  if (chooseApp) {
    const defaultApp = resolveAppForFile(relativePath, mapping, config.appByExtension);
    explicitApp = await pickApp(config, defaultApp);
    if (explicitApp === undefined) return; // user cancelled QuickPick
  }

  const root = await ensureMountRoot(vscode, mapping, config.reconnectTimeoutSeconds);
  if (!root) return; // user cancelled SMB reconnect

  const targetPath = await resolveSafeTarget(root, relativePath);
  if (!reveal) {
    const stat = await fs.stat(targetPath);
    if (!stat.isFile()) {
      throw new Error('Please select a file to open in a local application.');
    }
  }

  const appPath = reveal
    ? ''
    : resolveAppForFile(targetPath, mapping, config.appByExtension, explicitApp);

  await launchNative(targetPath, { reveal, appPath });
}

function activate(context) {
  const register = (id, opts) =>
    vscode.commands.registerCommand(id, async uri => {
      try {
        await handleAction(uri, opts);
      } catch (err) {
        vscode.window.showErrorMessage(`Remote Native Bridge: ${err.message || err}`);
      }
    });

  context.subscriptions.push(
    register('remoteNativeBridge.open', { reveal: false, chooseApp: false }),
    register('remoteNativeBridge.openWith', { reveal: false, chooseApp: true }),
    register('remoteNativeBridge.reveal', { reveal: true, chooseApp: false }),
    vscode.commands.registerCommand('remoteNativeBridge.configure', () =>
      vscode.commands.executeCommand(
        'workbench.action.openSettings',
        'remoteNativeBridge.mappings'
      )
    )
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
