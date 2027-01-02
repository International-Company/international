/** Who sends messages to the groups: the tellers' supervisor, and whoever runs the settings. */
export const BROADCAST_ACCESS = ['treasury.supervise', 'settings.manage'];

/** The sender as the audit and the history name them. */
export const senderOf = (actor: { id: string; name: string }, session: { user: { fullNameAr?: string | null } }) => ({
  ...actor,
  name: session.user.fullNameAr || actor.name,
});
