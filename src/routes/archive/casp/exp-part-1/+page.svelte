<script lang="ts">
import SurveyReader from "#lib/exp/qualtrics/v1/SurveyReader.svelte";
import type { Survey } from "#lib/exp/qualtrics/v1/Survey.ts";
import surveyJson from "#archive/casp/_surveys/exp-part-1.json";

const survey = surveyJson as unknown as Survey; // Generated to match `Survey`
</script>

<svelte:head>
    <title>{survey.title}</title>
</svelte:head>

<SurveyReader {survey} />
