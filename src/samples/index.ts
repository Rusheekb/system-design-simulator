import type { Design } from '../types';
import { chat } from './chat';
import { flashSale } from './flashSale';
import { newsFeed } from './newsFeed';
import { rideHailing } from './rideHailing';
import { starter } from './starter';
import type { Sample } from './types';
import { urlShortener } from './urlShortener';
import { video } from './video';

export const SAMPLES: Sample[] = [starter, urlShortener, newsFeed, chat, video, rideHailing, flashSale];

export const BLANK_ID = 'blank';

export const sampleById = (id: string): Sample | undefined => SAMPLES.find((s) => s.id === id);

export const blankDesign = (): Design => ({ nodes: [], edges: [] });

export type { Sample, Experiment, Action, GoalContext } from './types';
