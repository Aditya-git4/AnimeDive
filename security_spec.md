# Anime Type Security Specification

## 1. Data Invariants
- Every user document under `/users/{userId}` and every subcollection document (`watchHistory`, `watchlist`, `customStreams`) is strictly isolated to its owning authenticated user (`request.auth.uid == userId`).
- PII (`email`) resides strictly inside `/users/{userId}` and is never readable or listable by any other user.
- Every document write requires `request.auth.token.email_verified == true` and validates exact allowed/required keys, data types, string lengths, list sizes, ID regexes, and server timestamps (`request.time`).
- `createdAt`, `uid`, and `animeId` fields are immutable after creation.
- Custom stream URLs must match `^https?://.+` and are strictly bounded to 1000 characters.

## 2. The Dirty Dozen Negative Test Payloads
1. **Unauthenticated profile read**: GET `/users/alice` with `auth = null` → `PERMISSION_DENIED`.
2. **Cross-user profile read (PII leak)**: GET `/users/alice` as `bob` → `PERMISSION_DENIED`.
3. **Cross-user watch history write**: SET `/users/alice/watchHistory/101` as `bob` → `PERMISSION_DENIED`.
4. **UID spoofing on create**: SET `/users/alice/watchHistory/101` as `alice` with `{ uid: "bob" }` → `PERMISSION_DENIED`.
5. **Shadow field injection**: UPDATE `/users/alice` with `{ isAdmin: true, theme: "dark" }` → `PERMISSION_DENIED`.
6. **Blanket user list scrape**: LIST `/users` as signed-in user → `PERMISSION_DENIED`.
7. **Unverified email write**: CREATE `/users/alice` with `email_verified: false` → `PERMISSION_DENIED`.
8. **Poisoned document ID**: SET `/users/alice/watchHistory/../../bad$id` → `PERMISSION_DENIED`.
9. **Oversized URL poisoning**: SET `/users/alice/customStreams/101_1` with 1500-char `url` → `PERMISSION_DENIED`.
10. **Non-HTTP stream scheme (`javascript:`)**: SET `/users/alice/customStreams/101_1` with `url: "javascript:alert(1)"` → `PERMISSION_DENIED`.
11. **Client-spoofed timestamp**: CREATE `/users/alice/watchHistory/101` with past `updatedAt` != `request.time` → `PERMISSION_DENIED`.
12. **Unbounded array injection**: UPDATE `/users/alice` with `interests` containing 25 strings → `PERMISSION_DENIED`.
