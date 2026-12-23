import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const changelogPath = path.join(rootDir, 'CHANGELOG.md');
const packageJsonPath = path.join(rootDir, 'package.json');

function getTodayDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseSemver(versionStr) {
  const match = versionStr.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return {
    major: parseInt(match[1], 10),
    minor: parseInt(match[2], 10),
    patch: parseInt(match[3], 10),
  };
}

function bumpVersion(currentVersion, type) {
  const semver = parseSemver(currentVersion) || { major: 1, minor: 0, patch: 0 };
  if (type === 'major') {
    return `${semver.major + 1}.0.0`;
  }
  if (type === 'minor') {
    return `${semver.major}.${semver.minor + 1}.0`;
  }
  return `${semver.major}.${semver.minor}.${semver.patch + 1}`;
}

function detectBumpType(unreleasedBody) {
  if (/breaking change/i.test(unreleasedBody) || /###\s*breaking/i.test(unreleasedBody)) {
    return 'major';
  }
  const addedMatch = unreleasedBody.match(/###\s*Added\s*\n([\s\S]*?)(?=(?:\n###|\s*$))/i);
  if (addedMatch && /-\s+\S+/.test(addedMatch[1])) {
    return 'minor';
  }
  return 'patch';
}

function runRelease() {
  if (!fs.existsSync(changelogPath)) {
    console.error(`CHANGELOG.md not found at ${changelogPath}`);
    process.exit(1);
  }
  if (!fs.existsSync(packageJsonPath)) {
    console.error(`package.json not found at ${packageJsonPath}`);
    process.exit(1);
  }

  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  let changelogContent = fs.readFileSync(changelogPath, 'utf8');

  const unreleasedHeaderMatch = changelogContent.match(/##\s*\[Unreleased\][^\n]*/i);
  if (!unreleasedHeaderMatch || unreleasedHeaderMatch.index === undefined) {
    console.error('Could not find [Unreleased] section in CHANGELOG.md.');
    process.exit(1);
  }

  const headerEnd = unreleasedHeaderMatch.index + unreleasedHeaderMatch[0].length;
  const afterHeader = changelogContent.slice(headerEnd);
  const nextSectionMatch = afterHeader.match(/\n##\s+\[/);
  const unreleasedEnd = nextSectionMatch && nextSectionMatch.index !== undefined
    ? headerEnd + nextSectionMatch.index
    : changelogContent.length;

  const unreleasedBody = changelogContent.slice(headerEnd, unreleasedEnd).trim();

  if (!unreleasedBody || !/-\s+\S+/.test(unreleasedBody)) {
    console.log('No unreleased changes found in CHANGELOG.md. Release cancelled.');
    return;
  }

  const args = process.argv.slice(2);
  const isDryRun = args.includes('--dry-run');

  let bumpType = 'patch';
  if (args.includes('--major')) bumpType = 'major';
  else if (args.includes('--minor')) bumpType = 'minor';
  else if (args.includes('--patch')) bumpType = 'patch';
  else bumpType = detectBumpType(unreleasedBody);

  const currentVersion = pkg.version && pkg.version !== '0.0.0'
    ? pkg.version
    : '1.5.0';

  const newVersion = bumpVersion(currentVersion, bumpType);
  const today = getTodayDate();

  console.log(`Current version : ${currentVersion}`);
  console.log(`Bump type       : ${bumpType}`);
  console.log(`New version     : ${newVersion}`);
  console.log(`Release date    : ${today}`);

  if (isDryRun) {
    console.log('\n[Dry Run] No files modified.');
    return;
  }

  // Update CHANGELOG.md
  const beforeHeader = changelogContent.slice(0, unreleasedHeaderMatch.index);
  const afterSection = changelogContent.slice(unreleasedEnd);

  const updatedChangelog = `${beforeHeader}## [Unreleased]\n\n## [${newVersion}] - ${today}\n\n${unreleasedBody}\n${afterSection}`;
  fs.writeFileSync(changelogPath, updatedChangelog, 'utf8');

  // Update package.json
  pkg.version = newVersion;
  fs.writeFileSync(packageJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  console.log(`\nSuccessfully released version ${newVersion}!`);
  console.log(`- Updated package.json version to ${newVersion}`);
  console.log(`- Released ${newVersion} in CHANGELOG.md under date ${today}`);
}

runRelease();
