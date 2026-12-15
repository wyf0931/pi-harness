export interface ParsedSemver {
  readonly raw: string
  readonly major: number
  readonly minor: number
  readonly patch: number
  readonly prerelease: readonly (number | string)[]
}

export const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/

export const PREID_PATTERN = /^[A-Za-z][0-9A-Za-z-]*$/

export function parseSemver(input: string): ParsedSemver | null {
  const match = SEMVER_PATTERN.exec(input)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  const prerelease = match[4]
    ? match[4].split('.').map(part => (/^\d+$/.test(part) ? Number(part) : part))
    : []
  return { raw: input, major, minor, patch, prerelease }
}

export function isValidSemver(input: string): boolean {
  return parseSemver(input) !== null
}

export function isPrerelease(input: string): boolean {
  const parsed = parseSemver(input)
  return parsed !== null && parsed.prerelease.length > 0
}

/**
 * Compares two valid SemVer 2.0.0 strings.
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const left = parseSemver(a)
  const right = parseSemver(b)
  if (!left) throw new Error(`Invalid SemVer version: "${a}"`)
  if (!right) throw new Error(`Invalid SemVer version: "${b}"`)

  if (left.major !== right.major) return left.major < right.major ? -1 : 1
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1

  const leftPre = left.prerelease
  const rightPre = right.prerelease
  if (leftPre.length === 0 && rightPre.length === 0) return 0
  if (leftPre.length === 0) return 1
  if (rightPre.length === 0) return -1

  const len = Math.max(leftPre.length, rightPre.length)
  for (let i = 0; i < len; i++) {
    const l = leftPre[i]
    const r = rightPre[i]
    if (l === undefined) return -1
    if (r === undefined) return 1
    if (l === r) continue
    if (typeof l === 'number' && typeof r === 'number') return l < r ? -1 : 1
    if (typeof l === 'number') return -1
    if (typeof r === 'number') return 1
    return l < r ? -1 : 1
  }
  return 0
}

export function isNewerVersion(candidate: string, current: string): boolean {
  return compareSemver(candidate, current) > 0
}

export type BumpKind = 'patch' | 'minor' | 'major' | 'prepatch' | 'preminor' | 'premajor' | 'prerelease' | 'graduate'

export function bumpSemver(current: string, target: BumpKind | string, preid = 'rc'): string {
  const parsed = parseSemver(current)
  if (!parsed) throw new Error(`Current version "${current}" is not valid SemVer 2.0.0.`)
  if (!PREID_PATTERN.test(preid)) {
    throw new Error(`Invalid prerelease identifier "${preid}". Expected letters/digits/hyphens starting with a letter (e.g. rc, beta, alpha).`)
  }

  const { major, minor, patch, prerelease } = parsed
  const hasPre = prerelease.length > 0

  switch (target) {
    case 'patch':
      return hasPre ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch + 1}`
    case 'minor':
      return hasPre && patch === 0 ? `${major}.${minor}.0` : `${major}.${minor + 1}.0`
    case 'major':
      return hasPre && minor === 0 && patch === 0 ? `${major}.0.0` : `${major + 1}.0.0`
    case 'graduate':
      if (!hasPre) throw new Error(`Version "${current}" is already a stable release.`)
      return `${major}.${minor}.${patch}`
    case 'prepatch':
      return `${major}.${minor}.${patch + 1}-${preid}.1`
    case 'preminor':
      return `${major}.${minor + 1}.0-${preid}.1`
    case 'premajor':
      return `${major + 1}.0.0-${preid}.1`
    case 'prerelease': {
      if (!hasPre) return `${major}.${minor}.${patch + 1}-${preid}.1`
      if (prerelease.length === 2 && prerelease[0] === preid && typeof prerelease[1] === 'number') {
        return `${major}.${minor}.${patch}-${preid}.${prerelease[1] + 1}`
      }
      if (prerelease[0] === preid && prerelease.length === 1) {
        return `${major}.${minor}.${patch}-${preid}.1`
      }
      const next = `${major}.${minor}.${patch}-${preid}.1`
      if (compareSemver(next, current) > 0) return next
      return `${major}.${minor}.${patch + 1}-${preid}.1`
    }
    default: {
      const explicit = target.startsWith('v') ? target.slice(1) : target
      if (!isValidSemver(explicit)) {
        throw new Error(
          `Invalid target version "${target}". Use patch | minor | major | prepatch | preminor | premajor | prerelease | graduate | X.Y.Z[-pre.N].`,
        )
      }
      if (compareSemver(explicit, current) <= 0) {
        throw new Error(`Target version "${explicit}" must be strictly newer than current version "${current}".`)
      }
      return explicit
    }
  }
}
