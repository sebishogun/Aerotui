"""Exercise saved screenshot metadata with fake terminal responses; no desktop opens."""
from pathlib import Path
import contextlib,importlib.util,io,json,sys,tempfile,unittest
from unittest.mock import patch

TARGET=Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).with_name('focused-window.py')
spec=importlib.util.spec_from_file_location('focused_window',TARGET)
driver=importlib.util.module_from_spec(spec);spec.loader.exec_module(driver)

class GridMetadataTests(unittest.TestCase):
    def capture(self,windows):
        with tempfile.TemporaryDirectory(prefix='aerotui-grid-metadata-') as directory:
            root=Path(directory);state=root/'state.json';state.write_text(json.dumps({'root':directory}))
            def remote(_state,*args):
                if args==('ls',):return json.dumps(windows)
                if args==('get-text','--ansi=no'):return 'Fixture frame'
                raise AssertionError('Unexpected terminal operation')
            with patch.object(driver,'remote',side_effect=remote),patch.object(driver,'action'), \
                 patch.object(driver,'client',return_value={'at':[0,0],'size':[960,720]}), \
                 patch.object(driver.subprocess,'run') as command,patch.object(driver.time,'sleep'), \
                 patch.object(sys,'argv',['focused-window.py',str(state),'shot','fixture']), \
                 contextlib.redirect_stdout(io.StringIO()):
                driver.main()
                self.assertEqual(command.call_count,1)
                self.assertEqual(command.call_args.args[0][0],'grim')
            return json.loads((root/'fixture-grid.json').read_text())

    def fixture(self):
        return [{'id':1,'env':{'TOKEN':'private-os-sentinel'},'tabs':[{'id':2,'title':'private-tab-sentinel','windows':[
            {'id':3,'pid':1234,'columns':80,'lines':24,'in_alternate_screen':True,
             'env':{'AUTH_TOKEN':'private-env-sentinel'},'cmdline':['program','private-command-sentinel'],
             'title':'private-title-sentinel','foreground_processes':[{'cmdline':['private-child-sentinel']}]}]}]}]

    def test_saved_artifact_excludes_environment_and_command_metadata_at_every_level(self):
        saved=self.capture(self.fixture());serialized=json.dumps(saved)
        self.assertNotIn('private-',serialized)
        self.assertEqual(saved[0]['tabs'][0]['windows'][0]['columns'],80)
        self.assertEqual(saved[0]['tabs'][0]['windows'][0]['lines'],24)
        self.assertEqual(saved[0]['tabs'][0]['windows'][0]['pid'],1234)
        self.assertTrue(saved[0]['tabs'][0]['windows'][0]['in_alternate_screen'])

    def test_preserves_separate_window_and_tab_grids(self):
        windows=self.fixture()
        windows.append({'id':4,'tabs':[{'id':5,'windows':[
            {'id':6,'pid':5678,'columns':120,'lines':40,'in_alternate_screen':False},
            {'id':7,'pid':9101,'columns':100,'lines':30,'in_alternate_screen':True}]}]})
        saved=self.capture(windows)
        observed=[(window['id'],tab['id'],terminal['id'],terminal['pid'],terminal['columns'],terminal['lines'])
                  for window in saved for tab in window['tabs'] for terminal in tab['windows']]
        self.assertEqual(observed,[(1,2,3,1234,80,24),(4,5,6,5678,120,40),(4,5,7,9101,100,30)])

if __name__=='__main__':unittest.main(argv=[__file__])
