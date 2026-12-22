import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ErrorCode } from '../decisions/types';

export const STATUS: Record<ErrorCode, ContentfulStatusCode> = {
  not_found: 404,
  forbidden: 403,
  stale: 409,
  invalid: 422,
};
