'use strict';

const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseSmbUrl, findMountedSmbVolume } = require('./mapping');

const runFile = promisify(execFile);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const activeReconnects = new Map();

async function isDirectory(dirPath) {
  try {
    return (await fs.stat(dirPath)).isDirectory();
  } catch {
    return false;
  }
}

async function queryMacSmbMount(smbInfo, preferredLocalPath) {
  const { stdout } = await runFile('/sbin/mount', ['-t', 'smbfs'], { timeout: 4000 });
  return findMountedSmbVolume(stdout, smbInfo, preferredLocalPath);
}

async function reconnectMacSmb(vscodeApi, mapping, smbInfo, timeoutSeconds) {
  const key = smbInfo.rawUrl;
  if (activeReconnects.has(key)) {
    return activeReconnects.get(key);
  }
  const label = mapping.name || smbInfo.share;
  const promise = vscodeApi.window.withProgress(
    {
      location: vscodeApi.ProgressLocation.Notification,
      title: `Connecting to ${label} via SMB — complete any Finder login prompt if shown`,
      cancellable: true,
    },
    async (_, token) => {
      await runFile('/usr/bin/open', [smbInfo.rawUrl], { timeout: 10000 });
      const maxChecks = Math.max(5, Math.min(300, Math.round(timeoutSeconds || 90)));
      for (let i = 0; i < maxChecks && !token.isCancellationRequested; i++) {
        await delay(1000);
        const found = await queryMacSmbMount(smbInfo, mapping.localPath);
        if (found) return found;
      }
      if (!token.isCancellationRequested) {
        throw new Error(
          `Timed out connecting to "${label}". Check your network/VPN and Finder SMB credentials, then try again.`
        );
      }
      return null;
    }
  );
  const tracked = Promise.resolve(promise).finally(() => {
    activeReconnects.delete(key);
  });
  activeReconnects.set(key, tracked);
  return tracked;
}

/**
 * Ensure the mapped local mount directory is available.
 * On macOS with smbUrl configured, checks active smbfs mounts and reconnects on demand.
 */
async function ensureMountRoot(vscodeApi, mapping, timeoutSeconds) {
  const localPath = String(mapping.localPath || '').trim();
  if (!localPath) {
    throw new Error('Mapping localPath is empty.');
  }

  const smbInfo = mapping.smbUrl ? parseSmbUrl(mapping.smbUrl) : null;

  if (process.platform === 'darwin' && smbInfo) {
    const mounted = await queryMacSmbMount(smbInfo, localPath);
    if (mounted) return mounted;
    if (await isDirectory(localPath)) return localPath;
    return reconnectMacSmb(vscodeApi, mapping, smbInfo, timeoutSeconds);
  }

  if (await isDirectory(localPath)) {
    return localPath;
  }

  throw new Error(
    `Local mapped directory not found: "${localPath}". Ensure the network share or mount is connected.`
  );
}

/**
 * Safely resolve target path under root and verify realpath containment (blocks symlink escapes).
 */
async function resolveSafeTarget(root, relativePath) {
  const realRoot = await fs.realpath(root);
  const candidate = relativePath ? path.join(realRoot, ...relativePath.split('/')) : realRoot;
  let realTarget;
  try {
    realTarget = await fs.realpath(candidate);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new Error(
        `Mapped file not found locally: "${candidate}". Refresh the folder or check that the mount is in sync.`
      );
    }
    throw err;
  }

  const rootCmp = process.platform === 'win32' || process.platform === 'darwin'
    ? realRoot.toLowerCase()
    : realRoot;
  const targetCmp = process.platform === 'win32' || process.platform === 'darwin'
    ? realTarget.toLowerCase()
    : realTarget;
  const sep = path.sep;
  const prefix = rootCmp.endsWith(sep) ? rootCmp : rootCmp + sep;

  if (targetCmp !== rootCmp && !targetCmp.startsWith(prefix)) {
    throw new Error('Target path escapes the configured mount directory.');
  }
  return realTarget;
}

/**
 * Open or reveal a local path using the host OS native launcher (no shell interpolation).
 */
async function launchNative(targetPath, { reveal = false, appPath = '' } = {}) {
  const platform = process.platform;

  if (platform === 'darwin') {
    if (reveal) {
      await runFile('/usr/bin/open', ['-R', targetPath], { timeout: 15000 });
      return;
    }
    const args = appPath ? ['-a', appPath, targetPath] : [targetPath];
    await runFile('/usr/bin/open', args, { timeout: 15000 });
    return;
  }

  if (platform === 'win32') {
    if (reveal) {
      await runFile('explorer.exe', [`/select,${targetPath}`], { timeout: 15000 }).catch(err => {
        // explorer.exe often exits with code 1 even on success
        if (err && err.code !== 1) throw err;
      });
      return;
    }
    if (appPath) {
      await runFile(appPath, [targetPath], { timeout: 15000 });
    } else {
      await runFile('cmd.exe', ['/d', '/c', 'start', '', targetPath], { timeout: 15000 });
    }
    return;
  }

  // Linux / BSD
  if (reveal) {
    const stat = await fs.stat(targetPath);
    const dir = stat.isDirectory() ? targetPath : path.dirname(targetPath);
    await runFile('xdg-open', [dir], { timeout: 15000 });
    return;
  }
  if (appPath) {
    await runFile(appPath, [targetPath], { timeout: 15000 });
  } else {
    await runFile('xdg-open', [targetPath], { timeout: 15000 });
  }
}

module.exports = {
  ensureMountRoot,
  resolveSafeTarget,
  launchNative,
};
