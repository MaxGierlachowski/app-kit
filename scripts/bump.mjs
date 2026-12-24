/** Points the text of a package.json or workflow to another version of the kit. */
export const tarball = (version) => `https://github.com/MaxGierlachowski/app-kit/releases/download/v${version}/mxgi-app-kit-${version}.tgz`
const TARBALL = /https:\/\/github\.com\/MaxGierlachowski\/app-kit\/releases\/download\/v[\d.]+\/mxgi-app-kit-[\d.]+\.tgz/g
const ACTION = /(MaxGierlachowski\/app-kit\/actions\/[a-z-]+)@v[\d.]+/g

export function bump(text, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Not a version: ${version}`)
  return text.replace(TARBALL, tarball(version)).replace(ACTION, `$1@v${version}`)
}
