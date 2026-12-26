// What "phone" means everywhere (the app's phone layout, the home page's song box): --bp-phone wide or
// --bp-phone-height tall at most (tokens.css). A module of its own so the home page can ask without React.
import { tokenValue } from '../theme/tokens';

/** Phone-sized: --bp-phone wide or --bp-phone-height tall at most (tokens.css). */
export const phoneQuery = () => `(max-width: ${tokenValue('--bp-phone')}), (max-height: ${tokenValue('--bp-phone-height')})`;
/** A phone held sideways: the chat, its foot and nothing else fit. */
export const shortQuery = () => `(max-height: ${tokenValue('--bp-phone-height')})`;
