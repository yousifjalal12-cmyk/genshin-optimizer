import { CardThemed } from '@genshin-optimizer/common/ui'
import { Box, CardContent, Link, Typography } from '@mui/material'
import ReactGA from 'react-ga4'
import { Trans, useTranslation } from 'react-i18next'
import DownloadAppCard from './DownloadAppCard'
import InventoryCard from './InventoryCard'

export default function PageHome() {
  ReactGA.send({ hitType: 'pageview', page: '/home' })
  // Only what helps using the optimizer: what it is + your inventory at a glance
  return (
    <Box
      sx={{
        my: 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        maxWidth: 1100,
        mx: 'auto',
      }}
    >
      <IntroCard />
      <DownloadAppCard />
      <InventoryCard />
    </Box>
  )
}

function IntroCard() {
  const { t } = useTranslation('page_home')
  return (
    <CardThemed>
      <CardContent>
        <Typography variant="subtitle1">
          <Trans t={t} i18nKey="intro">
            The <strong>ultimate</strong>{' '}
            <Link
              href="https://genshin.mihoyo.com/"
              target="_blank"
              rel="noreferrer"
            >
              <i>Genshin Impact</i>
            </Link>{' '}
            calculator, GO will keep track of your artifact/weapon/character
            inventory, and help you create the best build based on how you play,
            with what you have.
          </Trans>
        </Typography>
      </CardContent>
    </CardThemed>
  )
}
