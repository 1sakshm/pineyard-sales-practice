/**
 * The two stages an action can run at.
 *
 * Its own module so the catalogue and the scope can both name it without one
 * importing the other — they are read together everywhere and depend on each
 * other nowhere.
 *
 * `LifecycleHook.stage` is `string | null` on the wire, because the platform
 * may add a stage on its own release train and a tab that dropped an unknown
 * one would hide an action that runs on the customer's calls. This type is
 * what the editor handles; `asStage` is the narrowing, and its `null` is the
 * answer for everything else.
 */
export type ActionStage = 'pre_call' | 'post_call';

export function asStage(value: string | null | undefined): ActionStage | null {
  return value === 'pre_call' || value === 'post_call' ? value : null;
}
