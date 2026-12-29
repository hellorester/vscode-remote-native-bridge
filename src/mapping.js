'use strict';

const path = require('node:path');

/**
 * Extract the SSH host name from a VS Code Remote SSH URI authority.
 * Example: "ssh-remote+windows" -> "windows"
 */
function parseSshHost(authority) {
  if (typeof authority !== 'string') return null;
  const prefix = 'ssh-remote+';
  if (!authority.toLowerCase().startsWith(prefix)) return null;
  const raw = authority.slice(prefix.length).trim();
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Normalize a remote path (Windows or POSIX) into a canonical forward-slash form.
 * Examples:
 *   "D:\\Courses\\OS\\" -> { path: "/d:/Courses/OS", caseInsensitive: true }
 *   "/D:/Courses/OS"    -> { path: "/d:/Courses/OS", caseInsensitive: true }
 *   "/home/user/docs/"  -> { path: "/home/user/docs", caseInsensitive: false }
 */
function normalizeRemotePath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new Error('Remote path is empty.');
  }
  let p = rawPath.trim().replace(/\\/g, '/');
  // Strip duplicate slashes except leading
  p = p.replace(/\/{2,}/g, '/');
  // Detect Windows drive letter: "D:/..." or "/D:/..."
  const winMatch = /^\/?([a-zA-Z]):(?:\/(.*))?$/.exec(p);
  if (winMatch) {
    const drive = winMatch[1].toLowerCase();
    const rest = (winMatch[2] || '').replace(/\/+$/, '');
    return {
      path: rest ? `/${drive}:/${rest}` : `/${drive}:`,
      caseInsensitive: true,
    };
  }
  if (!p.startsWith('/')) {
    p = '/' + p;
  }
  if (p.length > 1) {
    p = p.replace(/\/+$/, '');
  }
  return { path: p, caseInsensitive: false };
}

/**
 * Validate and extract a safe relative path from a remote file URI against a normalized remote root.
 * Returns null if the URI is not inside the root.
 */
function computeRelativePath(uriPath, remoteRoot) {
  const target = normalizeRemotePath(uriPath);
  const root = normalizeRemotePath(remoteRoot);
  const caseInsensitive = target.caseInsensitive || root.caseInsensitive;

  const targetCmp = caseInsensitive ? target.path.toLowerCase() : target.path;
  const rootCmp = caseInsensitive ? root.path.toLowerCase() : root.path;

  let rel = '';
  if (targetCmp === rootCmp) {
    rel = '';
  } else if (rootCmp === '/') {
    rel = target.path.slice(1);
  } else if (targetCmp.startsWith(rootCmp + '/')) {
    rel = target.path.slice(root.path.length + 1);
  } else {
    return null;
  }

  if (!rel) return '';
  const segments = rel.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || /[\\:\x00]/.test(seg)) {
      throw new Error('Invalid remote path segment.');
    }
  }
  return segments.join('/');
}

/**
 * Find the most specific mapping matching a VS Code Remote SSH URI.
 * Prefers exact host match over '*', then longest normalized remotePath.
 */
function matchMapping(uri, mappings) {
  if (!uri || uri.scheme !== 'vscode-remote') {
    throw new Error('Selected item is not a Remote SSH resource.');
  }
  const host = parseSshHost(uri.authority);
  if (!host) {
    throw new Error('Only Remote SSH workspaces (ssh-remote) are supported.');
  }
  if (!Array.isArray(mappings) || mappings.length === 0) {
    return null;
  }

  let best = null;
  for (const entry of mappings) {
    if (!entry || typeof entry !== 'object') continue;
    if (!entry.remoteHost || !entry.remotePath || !entry.localPath) continue;

    const entryHost = String(entry.remoteHost).trim();
    const isWildcard = entryHost === '*';
    if (!isWildcard && entryHost.toLowerCase() !== host.toLowerCase()) continue;

    let relativePath;
    try {
      relativePath = computeRelativePath(uri.path, entry.remotePath);
    } catch {
      continue;
    }
    if (relativePath === null) continue;

    const normRoot = normalizeRemotePath(entry.remotePath).path;
    const score = (isWildcard ? 0 : 1_000_000) + normRoot.length;
    if (!best || score > best.score) {
      best = { mapping: entry, relativePath, host, score };
    }
  }

  if (!best) return null;
  return { mapping: best.mapping, relativePath: best.relativePath, host: best.host };
}

/**
 * Validate an SMB URL (smb:// or cifs://) and parse server and share name.
 */
function parseSmbUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid smbUrl format.');
  }
  if (parsed.protocol !== 'smb:' && parsed.protocol !== 'cifs:') {
    throw new Error('smbUrl must use smb:// or cifs:// scheme.');
  }
  const server = parsed.hostname;
  const shareSegment = parsed.pathname.replace(/^\/+/, '').split('/')[0];
  if (!server || !shareSegment) {
    throw new Error('smbUrl must include both server hostname and share name.');
  }
  return {
    server: server.toLowerCase(),
    share: decodeURIComponent(shareSegment),
    rawUrl: trimmed,
  };
}

/**
 * Parse macOS `/sbin/mount -t smbfs` stdout to find an already-mounted volume
 * matching the given SMB server & share (including numbered mount points like `/Volumes/Share-1`).
 */
function findMountedSmbVolume(mountOutput, smbInfo, preferredLocalPath) {
  if (!mountOutput || !smbInfo) return null;
  const escapedShare = smbInfo.share.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const preferredNorm = preferredLocalPath ? preferredLocalPath.replace(/\/+$/, '') : '';
  const candidates = [];

  for (const line of String(mountOutput).split(/\r?\n/)) {
    // Example: //user@192.0.2.10/ShareName on /Volumes/ShareName (smbfs, nodev, nosuid, mounted by alice)
    const match = /^\/\/(?:[^/@]*@)?([^/]+)\/(.+?) on (\/.+?) \(smbfs,/.exec(line);
    if (!match) continue;
    const mountedServer = match[1].toLowerCase();
    let mountedShare;
    try {
      mountedShare = decodeURIComponent(match[2]);
    } catch {
      mountedShare = match[2];
    }
    const mountPoint = match[3];
    if (mountedServer !== smbInfo.server) continue;
    if (mountedShare.toLowerCase() !== smbInfo.share.toLowerCase()) continue;
    if (preferredNorm && mountPoint === preferredNorm) {
      return mountPoint;
    }
    if (new RegExp(`^/Volumes/${escapedShare}(?:-\\d+)?$`, 'i').test(mountPoint)) {
      candidates.push(mountPoint);
    } else {
      candidates.push(mountPoint);
    }
  }
  return candidates[0] || null;
}

/**
 * Check whether a file extension is permitted by mapping.extensions (if configured).
 */
function isExtensionAllowed(filePath, mapping) {
  if (!mapping || !Array.isArray(mapping.extensions) || mapping.extensions.length === 0) {
    return true;
  }
  const ext = path.extname(filePath).toLowerCase();
  if (!ext) return false;
  return mapping.extensions.some(e => {
    const norm = String(e || '').trim().toLowerCase();
    return norm === ext || (norm && !norm.startsWith('.') && `.${norm}` === ext);
  });
}

/**
 * Resolve which local application should open a file:
 *   1. explicit override (from "Open With…")
 *   2. per-extension override in appByExtension
 *   3. mapping.app
 *   4. empty string (OS default application)
 */
function resolveAppForFile(filePath, mapping, appByExtension, explicitApp) {
  if (typeof explicitApp === 'string') {
    return explicitApp.trim();
  }
  const ext = path.extname(filePath).toLowerCase();
  if (ext && appByExtension && typeof appByExtension === 'object') {
    for (const [k, v] of Object.entries(appByExtension)) {
      const normKey = k.trim().toLowerCase();
      if ((normKey === ext || `.${normKey}` === ext) && typeof v === 'string' && v.trim()) {
        return v.trim();
      }
    }
  }
  if (mapping && typeof mapping.app === 'string' && mapping.app.trim()) {
    return mapping.app.trim();
  }
  return '';
}

module.exports = {
  parseSshHost,
  normalizeRemotePath,
  computeRelativePath,
  matchMapping,
  parseSmbUrl,
  findMountedSmbVolume,
  isExtensionAllowed,
  resolveAppForFile,
};
