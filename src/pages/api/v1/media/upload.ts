import type { APIRoute } from 'astro';
import { apiError, authenticate, requestIdOf, type ApiErrorCode } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';
import { MediaUploadError, uploadImage } from '../../../../services/media-upload';

const errorCodes: Partial<Record<number, ApiErrorCode>> = {
  400: 'bad_request', 413: 'payload_too_large', 415: 'unsupported_media_type',
  422: 'validation_error', 502: 'upstream_error', 503: 'unavailable',
};

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const authenticated = authenticate(request, rt, clientAddress, 'publish');
  if (!authenticated.ok) return authenticated.response;
  try {
    return Response.json({ url: await uploadImage(request, rt) }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return error instanceof MediaUploadError
      ? apiError(errorCodes[error.status] ?? 'upstream_error', error.message, requestIdOf(request))
      : apiError('upstream_error', '无法连接图床。', requestIdOf(request));
  }
};
