export const photoReviewTags = {
  blurry: 'Photo Review/Blurry',
  cleanup: 'Photo Review/Possibly disposable',
};

export type PhotoReviewCategory = keyof typeof photoReviewTags;

const german = {
  review: 'Fotos prüfen',
  random: 'Zufällige Fotos',
  blurry: 'Unscharfe Fotos',
  cleanup: 'Möglicherweise nicht mehr benötigt',
  empty: 'In dieser Kategorie liegen keine weiteren Vorschläge vor.',
  unavailable: 'Für dein Konto sind noch keine Vorschläge aus der lokalen Fotoprüfung verfügbar.',
  roundDone: 'Keine neuen Zufallsfotos in dieser Runde.',
  newRound: 'Neue Zufallsrunde',
  loadError: 'Die Fotos konnten nicht geladen werden.',
  trashPrompt: 'Dieses Foto in den Papierkorb verschieben?',
  previewError: 'Die Vorschau konnte nicht geladen werden.',
  suggestions: 'Vorschläge aus der lokalen Prüfung. Du entscheidest, welche Fotos du behältst.',
};

const english: typeof german = {
  review: 'Review photos',
  random: 'Random photos',
  blurry: 'Blurry photos',
  cleanup: 'Possibly disposable',
  empty: 'There are no more suggestions in this category.',
  unavailable: 'No local photo review suggestions are available for your account yet.',
  roundDone: 'No new random photos in this round.',
  newRound: 'Start a new random round',
  loadError: 'Could not load the photos.',
  trashPrompt: 'Move this photo to the trash?',
  previewError: 'Could not load the preview.',
  suggestions: 'Suggestions from local analysis. You decide which photos to keep.',
};

export const photoReviewLabels = (language: string | null | undefined) =>
  language?.toLowerCase().startsWith('de') ? german : english;
