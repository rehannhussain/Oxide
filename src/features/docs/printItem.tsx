/** Item cell for printed documents: code and name, with the part number underneath when there is one. */
export function printItem(item: { code: string; name: string; part_no?: string | null }) {
  return (
    <>
      {item.code} {item.name}
      {item.part_no && <div className="text-[9px] text-gray-600">Part no {item.part_no}</div>}
    </>
  )
}
