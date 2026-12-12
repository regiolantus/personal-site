// shapes shared by /api/comments and the browser script calling it.

export interface SiteComment {
  id: number;
  name: string;
  body: string;
  created_at: string;
}

export interface CommentsListResponse {
  comments: SiteComment[];
}

export interface CommentPostResponse {
  comment?: SiteComment;
  error?: string;
}

export interface NewCommentRequest {
  page?: unknown;
  name?: unknown;
  body?: unknown;
  token?: unknown;
}

/** name shown for comments posted without one. */
export const ANON_NAME = "Anon";
export const MAX_NAME = 50;
export const MAX_BODY = 2000;
export const MAX_PAGE = 200;
