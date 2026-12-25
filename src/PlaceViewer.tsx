import { createContext, useContext, useState, type ReactNode } from 'react'
import type { PublicVenue } from './venueFacts.ts'
import { VenueDialog, type LibraryActions } from './VenueDialog.tsx'

export type BranchView = { place: PublicVenue; choose: (index: number) => void; focused?: number }
const VenueContext = createContext<{ view?: BranchView; open: (view: BranchView) => void }>({
  open: () => {},
})
export const usePlaceViewer = () => useContext(VenueContext)

export function PlaceViewer({
  children,
  mixed,
  library,
}: {
  children: ReactNode
  mixed: boolean
  library: LibraryActions
}) {
  const [view, setView] = useState<BranchView>()
  return (
    <VenueContext.Provider value={{ view, open: setView }}>
      {children}
      {view && (
        <VenueDialog library={library} view={view} close={() => setView(undefined)} mixed={mixed} />
      )}
    </VenueContext.Provider>
  )
}
