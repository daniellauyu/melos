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
