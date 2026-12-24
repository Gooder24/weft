// Tests: a homeserver that only says whose access token it is, for a few made-up people (the token is the key).
import { bearer, json } from './http.ts';

export const PEOPLE = { owner: '@owner:weft.test', anna: '@anna:weft.test', boris: '@boris:weft.test', ghost: '@net_ghost:weft.test' };

export const fakeWhoami = () => Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  routes: {
    '/_matrix/client/v3/account/whoami': (req) => {
      const user = (PEOPLE as Record<string, string>)[bearer(req)];
      return user ? json({ user_id: user }) : json({ errcode: 'M_UNKNOWN_TOKEN', error: 'nope' }, 401);
    },
  },
});
