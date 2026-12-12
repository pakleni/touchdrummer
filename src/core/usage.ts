/** The bands lessons are counted in. They match the lists the server accepts (server/src/events.ts). */
export const accuracyBand = (accuracy: number): string => (accuracy < 0.5 ? '0-49' : accuracy < 0.7 ? '50-69' : accuracy < 0.9 ? '70-89' : '90-100');
export const tempoBand = (bpm: number): string => (bpm < 70 ? '<70' : bpm < 100 ? '70-99' : bpm < 130 ? '100-129' : '130+');
