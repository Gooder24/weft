// Every connector the host runs. A new platform is a file next to this one and a line here (plus its icon and
// name in the client's `CONNECTORS`, app/src/main/).
import { cofounder } from './cofounder.ts';
import { discordbot } from './discordbot.ts';
import { packeta } from './packeta.ts';
import { orders } from './orders.ts';
import { notifications, sms, SOCIAL_NETS } from './phone.ts';
import { vinted } from './vinted.ts';

export const CONNECTORS = [vinted, packeta, orders, cofounder, discordbot, sms, notifications, ...SOCIAL_NETS];
