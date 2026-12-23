/** Names the browser tab after the page. React moves the element to the head. */
export function PageTitle({ title }: { title: string }) {
  return <title>{`${title} · Smart Garage`}</title>;
}
