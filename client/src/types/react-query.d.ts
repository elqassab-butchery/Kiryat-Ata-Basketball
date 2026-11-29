// The import is what makes this file a module, so the block below augments
// @tanstack/react-query rather than declaring a new module that shadows it.
import '@tanstack/react-query';

/**
 * Typed `meta` on mutations, read by the global success handler in main.tsx.
 *
 * Declared so a misspelt key is a build error rather than a confirmation that
 * silently never appears — or, worse, one that appears where it should not.
 */
declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /// Suppress the automatic confirmation: the result is already on screen.
      silent?: boolean;
      /// Say something more specific than "the changes were saved".
      successMessage?: string;
    };
  }
}
