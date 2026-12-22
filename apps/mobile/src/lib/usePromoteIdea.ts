/** Moving a previewed idea to another status from the preview card. */

import { useState, type Dispatch, type SetStateAction } from "react";
import {
  deriveTitle,
  type CaptureResponse,
  type IdeaStatus,
  type parseStatusFromMarkdown,
} from "@carnet/shared";

import { buildCapturePreviewResponse } from "./captureDisplay";
import { promoteIdea as omniPromoteIdea } from "./dispatcher";
import { promoteIdeaOnDisk } from "./promoteIdeaOnDisk";
import { slugify } from "./writer";

/** Pending OmniRoute idea result — held in state until user confirms save. */
export interface PendingIdea {
  slug: string;
  markdown: string;
  model: string;
}

export interface PromoteIdeaDeps {
  currentStatus: ReturnType<typeof parseStatusFromMarkdown>;
  pendingIdea: PendingIdea | null;
  setPendingIdea: Dispatch<SetStateAction<PendingIdea | null>>;
  response: CaptureResponse | null;
  setResponse: Dispatch<SetStateAction<CaptureResponse | null>>;
  setOmniModel: Dispatch<SetStateAction<string | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
  savedFilepath: string | null;
}

export function usePromoteIdea({
  currentStatus,
  pendingIdea,
  setPendingIdea,
  response,
  setResponse,
  setOmniModel,
  setError,
  savedFilepath,
}: PromoteIdeaDeps) {
  const [promoting, setPromoting] = useState(false);

  const promote = async (next: IdeaStatus) => {
    if (next === currentStatus || !pendingIdea) return;
    setError(null);
    setPromoting(true);

    try {
      const currentMd = response?.preview_markdown ?? pendingIdea.markdown;
      const result = await omniPromoteIdea(currentMd, next);
      const newSlug = slugify(deriveTitle(result.markdown)) || pendingIdea.slug;
      setPendingIdea({ slug: newSlug, markdown: result.markdown, model: result.model });
      setOmniModel(result.model);
      setResponse(buildCapturePreviewResponse(result.markdown, savedFilepath ?? undefined));

      // If file was already written, update it on disk — guarded by the mtime
      // check so a workstation edit synced in between our read and write is kept
      // rather than clobbered (closes the promote-idea race, TODO.md).
      if (savedFilepath) {
        const { conflict } = await promoteIdeaOnDisk(savedFilepath, next, result.markdown);
        if (conflict) {
          setError(
            "This note changed on disk — reopen it before promoting so your edits aren't lost.",
          );
        }
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPromoting(false);
    }
  };

  return { promoting, promote };
}
