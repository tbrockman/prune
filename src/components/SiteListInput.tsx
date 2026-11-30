import { Autocomplete, Chip, TextField } from '@mui/material';
import { useTabs } from '~hooks/useTabs';
import { getSuggestedUrls } from '~util/url';

export function SiteListInput(props: {
	value: string[];
	onChange: (next: string[]) => void;
	disabled?: boolean;
	placeholder?: string;
}) {
	const tabs = useTabs();

	return (
		<Autocomplete
			value={props.value}
			onChange={(_, newValue, reason) => {

				if (reason === 'blur') {
					return;
				}
				props.onChange(newValue);
			}}
			multiple
			freeSolo
			options={getSuggestedUrls(tabs) || []} // TODO: pre-fill options with currently open pages
			disableClearable
			filterSelectedOptions
			autoHighlight
			disabled={props.disabled}
			getOptionLabel={(option) => option}
			renderTags={(value: string[], getTagProps) =>
				value.map((option: string, index: number) => (
					<Chip
						variant="outlined"
						label={option}
						{...getTagProps({ index })}
						key={option + index}
					/>
				))
			}
			renderInput={(params) => (
				<>
					<TextField
						variant="filled"
						placeholder={props.placeholder}
						{...params}
						inputProps={{
							...params.inputProps,
							style: {
								minWidth: '31ch'
							},
						}}
					/>
				</>
			)}
		/>
	);
}
