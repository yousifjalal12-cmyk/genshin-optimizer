import { useDataManagerKeys } from '@genshin-optimizer/common/database-ui'
import {
  CardThemed,
  GeneralAutocompleteMulti,
  type GeneralAutocompleteOption,
  ModalWrapper,
  useInfScroll,
} from '@genshin-optimizer/common/ui'
import {
  type CharacterKey,
  charKeyToLocGenderedCharKey,
} from '@genshin-optimizer/gi/consts'
import { useDatabase, useDBMeta } from '@genshin-optimizer/gi/db-ui'
import { getCharEle } from '@genshin-optimizer/gi/stats'
import { CharacterCardPico, CharIconSide } from '@genshin-optimizer/gi/ui'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import CloseIcon from '@mui/icons-material/Close'
import {
  Alert,
  Box,
  Button,
  CardContent,
  CardHeader,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  Link,
  Skeleton,
  Switch,
  Typography,
} from '@mui/material'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import {
  addReadyTeam,
  loadReadyTeams,
  type ReadyTeam,
  readyTeamLink,
} from './readyTeams'

const COLUMNS = { xs: 1, sm: 2, lg: 3 }

/** lists the ready-made teams; choosing one adds it and opens its Rotation tab */
export default function ReadyTeamsModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { t, i18n } = useTranslation('page_team_rotation')
  const { t: tn } = useTranslation('charNames_gen')
  const database = useDatabase()
  const navigate = useNavigate()
  const { gender } = useDBMeta()
  const owned = useDataManagerKeys(database.chars)
  const nameOf = (key: CharacterKey) =>
    tn(charKeyToLocGenderedCharKey(key, gender))

  const [teams, setTeams] = useState<ReadyTeam[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open || teams) return
    setError('')
    loadReadyTeams()
      .then(setTeams)
      .catch((e: Error) => setError(e.message))
  }, [open, teams])

  const [onlyOwned, setOnlyOwned] = useState(owned.length > 0)
  const [charKeys, setCharKeys] = useState<CharacterKey[]>([])
  const usable = useMemo(() => {
    const have = new Set<CharacterKey>(owned)
    return (teams ?? []).filter(
      (r) => !onlyOwned || r.team.every((k) => have.has(k))
    )
  }, [teams, onlyOwned, owned])
  const shown = useMemo(
    () => usable.filter((r) => charKeys.every((k) => r.team.includes(k))),
    [usable, charKeys]
  )
  // teams per character, among those shown
  const count = useMemo(() => {
    const m = new Map<CharacterKey, number>()
    for (const r of shown) for (const k of r.team) m.set(k, (m.get(k) ?? 0) + 1)
    return m
  }, [shown])
  const options: GeneralAutocompleteOption<CharacterKey>[] = [
    ...new Set([...charKeys, ...usable.flatMap((r) => r.team)]),
  ]
    .map((key) => ({ key, label: nameOf(key), color: getCharEle(key) }))
    .sort((a, b) => a.label.localeCompare(b.label))

  const { numShow, setTriggerElement } = useInfScroll(18, shown.length)

  const use = (r: ReadyTeam) => {
    const link = readyTeamLink(r)
    const id = addReadyTeam(
      database,
      r,
      r.team.map(nameOf).join(' · '),
      link ? t('ready.source', { link }) : ''
    )
    onClose()
    navigate(`/teams/${id}/rotation`)
  }

  return (
    <ModalWrapper
      open={open}
      onClose={onClose}
      containerProps={{ maxWidth: 'lg' }}
    >
      <CardThemed>
        <CardHeader
          title={t('ready.title')}
          action={
            <IconButton onClick={onClose} aria-label={t('ready.close')}>
              <CloseIcon />
            </IconButton>
          }
        />
        <Divider />
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Typography variant="body2" dir={i18n.dir()}>
            {t('ready.tip')}
          </Typography>
          <Box
            sx={{
              display: 'flex',
              gap: 2,
              alignItems: 'center',
              flexWrap: 'wrap',
            }}
          >
            <GeneralAutocompleteMulti
              label={t('ready.search')}
              options={options}
              valueKeys={charKeys}
              onChange={setCharKeys}
              toImg={(key) => <CharIconSide characterKey={key} />}
              toExLabel={(key) => <strong>{count.get(key) ?? 0}</strong>}
              chipProps={{ variant: 'outlined' }}
              sx={{ flexGrow: 1, minWidth: 240 }}
            />
            <FormControlLabel
              control={
                <Switch
                  checked={onlyOwned}
                  onChange={(e) => setOnlyOwned(e.target.checked)}
                />
              }
              label={t('ready.onlyOwned')}
            />
          </Box>
          {error && <Alert severity="error">{error}</Alert>}
          {!teams && !error && <Skeleton variant="rectangular" height={400} />}
          {teams && (
            <Typography variant="body2" sx={{ opacity: 0.75 }} dir={i18n.dir()}>
              {t('ready.count', { n: shown.length, of: teams.length })}
            </Typography>
          )}
          <Grid container spacing={1.5} columns={COLUMNS}>
            {shown.slice(0, numShow).map((r) => (
              <Grid key={r.id ?? r.team.join()} size={1}>
                <ReadyTeamCard ready={r} onUse={() => use(r)} />
              </Grid>
            ))}
          </Grid>
          {shown.length > numShow && (
            <Skeleton
              ref={(node: HTMLElement | null) => {
                if (node) setTriggerElement(node)
              }}
              variant="rectangular"
              height={100}
            />
          )}
        </CardContent>
      </CardThemed>
    </ModalWrapper>
  )
}

function ReadyTeamCard({
  ready: r,
  onUse,
}: {
  ready: ReadyTeam
  onUse: () => void
}) {
  const { t, i18n } = useTranslation('page_team_rotation')
  const database = useDatabase()
  const link = readyTeamLink(r)
  return (
    <CardThemed bgt="light" sx={{ height: '100%' }}>
      <CardContent
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 1,
          '&:last-child': { pb: 2 },
        }}
      >
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: 1,
          }}
        >
          {r.team.map((key, i) => {
            const mine = database.chars.get(key)?.constellation
            return (
              <Box key={key} sx={{ opacity: mine === undefined ? 0.45 : 1 }}>
                <CharacterCardPico characterKey={key} hideFav />
                <Typography
                  variant="caption"
                  component="div"
                  dir={i18n.dir()}
                  sx={{
                    textAlign: 'center',
                    color:
                      mine === undefined || mine < r.cons[i]
                        ? 'warning.main'
                        : undefined,
                  }}
                >
                  {mine === undefined
                    ? t('ready.missing')
                    : t('ready.cons', { n: r.cons[i] })}
                </Typography>
              </Box>
            )
          })}
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'end', gap: 1 }}>
          <Box sx={{ flexGrow: 1 }}>
            <Typography
              variant="caption"
              component="div"
              dir={i18n.dir()}
              sx={{ opacity: 0.7, textAlign: 'left' }}
            >
              {t('ready.dps')}
            </Typography>
            <Typography sx={{ fontWeight: 700 }}>
              {r.dps.toLocaleString('en-US')}
              {link && (
                <Link
                  href={link}
                  target="_blank"
                  rel="noreferrer"
                  variant="caption"
                  sx={{ marginInlineStart: 1, fontWeight: 400 }}
                >
                  KQM
                </Link>
              )}
            </Typography>
          </Box>
          <Button
            variant="contained"
            size="small"
            startIcon={<AutoAwesomeIcon />}
            onClick={onUse}
          >
            {t('ready.use')}
          </Button>
        </Box>
      </CardContent>
    </CardThemed>
  )
}
