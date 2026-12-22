// Plain strings shared by the server page (column names) and the client rows, so not in a "use client" file.
// Lists stack until their tab is wide enough for columns.
export const MEMBER_COLS =
  "@min-[720px]:grid @min-[720px]:grid-cols-[minmax(0,3fr)_minmax(0,4fr)_minmax(0,6fr)_7rem] @min-[720px]:gap-x-6";
export const SHARE_COLS =
  "@min-[720px]:grid @min-[720px]:grid-cols-[minmax(0,3fr)_minmax(0,5fr)_minmax(0,3fr)_minmax(0,3fr)_7rem] @min-[720px]:gap-x-6";
