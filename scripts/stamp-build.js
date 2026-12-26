// Before a build (npm run dist): writes build-info.json (version, commit, branch), which the title bar shows. The
// version is the one the build gets (build-installer.cjs). package.json changes in a pull request, never here: a build
// that rewrote it left the checkout modified, and the next pull ended in a stash or a conflict.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { buildVersion } = require('./build-installer.cjs');

const root = path.resolve(__dirname, '..');

const git = (cmd) => {
    try { return execSync(`git ${cmd}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (_) { return ''; }
};

function stampBuild() {
    const version = buildVersion();
    const info = {
        version,
        commit: (git('rev-parse --short HEAD') || 'unknown') + (git('status --porcelain') ? '-dirty' : ''),
        branch: git('rev-parse --abbrev-ref HEAD') || 'unknown',
        builtAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(root, 'build-info.json'), JSON.stringify(info, null, 2) + '\n', 'utf8');
    return info;
}

if (require.main === module) {
    const info = stampBuild();
    console.log(`[build] version ${info.version} (${info.commit}) on ${info.branch}`);
}

module.exports = { stampBuild };
