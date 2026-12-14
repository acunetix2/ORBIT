// Main -> renderer event bus. `main.ts` installs the sender once the window exists.
type Sender = (event: string, payload: unknown) => void;
let sender: Sender = () => {};
export const setSender = (s: Sender) => (sender = s);
export const emit = (event: string, payload: unknown) => sender(event, payload);
