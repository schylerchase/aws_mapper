const assert=require('node:assert/strict');

// Runs in the packaged main process via the launcher's verified loopback connection.
// Do not replace dialog functions or call the updater implementation directly.
function packagedWindow(expected){
  const req=process.mainModule.require.bind(process.mainModule);
  const {app,BrowserWindow,Menu}=req('electron');
  const path=req('node:path');
  const windows=BrowserWindow.getAllWindows();
  if(!app.isPackaged||windows.length!==1||process.pid!==expected.child||
      app.getVersion()!==expected.version||path.relative(process.execPath,expected.binary)||
      path.relative(process.env.PORTABLE_EXECUTABLE_FILE,expected.exe))throw Error('Wrong native app');
  const win=windows[0];
  const handle=win.getNativeWindowHandle().readBigUInt64LE().toString();
  if(!win.isVisible()||win.webContents.getURL()!==expected.url)throw Error('Wrong native window');
  if(expected.handle!==undefined){
    if(handle!==expected.handle||!win.isEnabled())throw Error('Mapper window changed or blocked');
    const one=(menu,label)=>{
      const matches=menu?.items.filter(item=>item.label===label);
      if(matches?.length!==1||!matches[0].enabled||!matches[0].visible)throw Error('Unavailable menu: '+label);
      return matches[0];
    };
    const tools=one(Menu.getApplicationMenu(),'Tools');
    const update=one(tools.submenu,'Check for Updates...');
    // Returning the dialog promise would block its Windows responder.
    update.click(update,win);
  }
  return handle;
}

async function bindTarget(launcher,page,main,env){
  const url=page.url();
  require('./exe-fixture.cjs').verifyPackage(url,env,main);
  const expected={url,child:main.pid,binary:main.binary,exe:env.EXE,version:env.PORTABLE_VERSION};
  const handle=await main.evaluate(packagedWindow,expected);
  assert.match(handle,/^[1-9]\d*$/);
  const update=async()=>{
    assert.equal(launcher.exitCode,null,'Launcher exited before update');
    assert.equal(await main.evaluate(packagedWindow,{...expected,handle}),handle);
  };
  return Object.freeze({launcher,child:main.pid,binary:main.binary,handle,update});
}

module.exports={bindTarget,packagedWindow};
