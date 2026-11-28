/** Shared SELECT for track lists with viewer-specific flags. $1 must be the viewer id. */
export const TRACK_COLS = `t.*, u.first_name || coalesce(' ' || u.last_name, '') AS owner_name, u.username AS owner_username,
  EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = $1 AND f.track_id = t.id) AS is_favorite,
  EXISTS (SELECT 1 FROM library_items li WHERE li.user_id = $1 AND li.track_id = t.id) AS in_library`;
export const TRACK_FROM = `tracks t JOIN users u ON u.id = t.owner_id`;
