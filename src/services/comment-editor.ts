import type { Runtime } from './runtime';
import { IMGUR_IMAGE_HOST, imgurClientIdSchema } from './media-upload';

export function commentEditorConfig(rt: Runtime) {
  const site = rt.repo.site();
  return {
    hosts: [IMGUR_IMAGE_HOST],
    uploadEnabled: site.comment.allowImageUpload && imgurClientIdSchema.safeParse(rt.state.getImgurClientId()).success,
    maxBytes: 5 * 1024 * 1024,
  };
}

/**
 * Only show the comment image upload bar when uploads are configured and enabled,
 * or to a signed-in owner when image upload is toggled on but still needs Imgur setup.
 */
export function commentUploadBarVisible(options: {
  uploadEnabled: boolean;
  allowImageUpload: boolean;
  isOwnerSession: boolean;
}): boolean {
  return options.uploadEnabled || (options.isOwnerSession && options.allowImageUpload);
}
