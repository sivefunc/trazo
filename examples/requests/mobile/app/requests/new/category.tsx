// new-category
import { router } from 'expo-router'
import { type Category, categoryNames } from '../../../src/api'
import { useSession } from '../../../src/session'
import { Button, Screen, Title } from '../../../src/ui'

const categories: Category[] = ['repair', 'paperwork', 'health', 'other']

export default function NewCategory() {
  const { updateDraft } = useSession()
  return (
    <Screen>
      <Title>What kind of help?</Title>
      {categories.map((category) => (
        <Button
          key={category}
          testID={`category-${category}`}
          label={categoryNames[category]}
          onPress={() => {
            updateDraft({ category })
            router.push('/requests/new/details')
          }}
        />
      ))}
    </Screen>
  )
}
