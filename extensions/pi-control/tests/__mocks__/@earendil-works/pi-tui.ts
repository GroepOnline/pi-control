export class Text {
  text: string;
  constructor(text = "") { this.text = text; }
  render() { return [this.text]; }
}
export type AutocompleteItem = { value: string; label: string; description?: string };
export type AutocompleteProvider = {
  getSuggestions: (...args: any[]) => any;
  applyCompletion: (...args: any[]) => any;
};
