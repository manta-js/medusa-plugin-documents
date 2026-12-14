/** Select a distribution channel for a version already validated by the release gate. */
export function releaseTag(version) {
  if (typeof version !== 'string' || !version) throw new TypeError('Release version required')
  const prerelease = version.split('+', 1)[0].split('-').slice(1).join('-')
  if (!prerelease) return 'latest'
  const channel = prerelease.split('.', 1)[0]
  return channel === 'alpha' || channel === 'beta' ? channel : 'next'
}
