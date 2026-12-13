import { readUrlencodedForm } from './urlencoded-form';

export function readCommentForm(request: Request) {
  return readUrlencodedForm(request, 24_000);
}
