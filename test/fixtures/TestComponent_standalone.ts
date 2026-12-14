import { collect, h } from "../../src/standalone/runtime.ts";
import { clone } from "../../src/utils.ts";

type TestComponent = HTMLDivElement;

interface TestProps {
  text: string;
}

const view = h(/* html */ `
  <div id=test>
    @text
  </div>
`);

export function Test(props: TestProps): TestComponent {
  const root = clone(view);
  const refs = collect(root, view);

  refs.text.nodeValue = props.text;

  return root;
}
