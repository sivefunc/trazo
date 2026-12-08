/** Which version of the sample this build is (1 to 8), from `EXPO_PUBLIC_SAMPLE_VERSION`; default 1.
 * Each version changes the sample on purpose, to give Trazo a history to show. Nothing reads it yet. */
export function sampleVersion(): number {
  const version = Number(process.env.EXPO_PUBLIC_SAMPLE_VERSION)
  return Number.isInteger(version) && version >= 1 && version <= 8 ? version : 1
}
