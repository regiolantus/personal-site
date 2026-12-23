// shapes shared by /api/comments, /api/messages and the browser script calling them.

export interface SiteComment {
  id: number;
  name: string;
  body: string;
  created_at: string;
  /** posted by the site owner while signed in (src/server/owner.ts). */
  owner: boolean;
  /** written in the rambling's discord thread. */
  discord?: true;
}

export interface CommentsListResponse {
  comments: SiteComment[];
  /** true when the person loading the page is the signed-in owner. */
  viewerIsOwner: boolean;
}

export interface CommentPostResponse {
  /** the posted comment; absent when automod held it for review. */
  comment?: SiteComment;
  /** true when automod held the comment for the owner to review. */
  held?: boolean;
  error?: string;
}

export interface NewCommentRequest {
  page?: unknown;
  name?: unknown;
  body?: unknown;
  token?: unknown;
}

export interface NewMessageRequest {
  name?: unknown;
  contact?: unknown;
  body?: unknown;
  token?: unknown;
}

export interface MessagePostResponse {
  sent?: boolean;
  error?: string;
}

/** name shown for comments and messages sent without one. */
export const ANON_NAME = "Anon";
export const MAX_NAME = 50;
export const MAX_BODY = 2000;
export const MAX_PAGE = 200;
/** private messages may run longer than public comments. */
export const MAX_MESSAGE = 5000;
export const MAX_CONTACT = 200;
