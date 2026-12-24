import {
  Cloud, Cog, Database, Globe, HardDrive, Inbox, Layers, Search, Server, Split, Users, Waypoints, Zap,
  type LucideIcon,
} from 'lucide-react';
import type { NodeKind } from '../types';

export const KIND_ICON: Record<NodeKind, LucideIcon> = {
  client: Users,
  dns: Globe,
  cdn: Cloud,
  lb: Split,
  gateway: Waypoints,
  service: Server,
  worker: Cog,
  cache: Zap,
  sql: Database,
  nosql: Layers,
  queue: Inbox,
  storage: HardDrive,
  search: Search,
};
